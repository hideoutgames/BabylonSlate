import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { expect, test } from "@playwright/test";
import type { runFoliageWindingProof, runPooledLodProof, runPrimitiveLodProof, runSharedLodProof } from "../apps/editor/src/testing/pooled-lod-proof";
import { EDITOR_PRIMITIVES, encodePrimitiveGlb } from "../packages/assets/src/test-support/editor-primitives";

type Proof = typeof runPooledLodProof;
type SharedProof = typeof runSharedLodProof;

test("pooled model leaves draw at their own Auto LOD level, the far one through its source's coarser level", async ({ page }, testInfo) => {
  test.setTimeout(120_000);
  const errors: string[] = [];
  page.on("pageerror", (error) => errors.push(error.message));
  page.on("console", (message) => {
    if (["error", "warning"].includes(message.type()) && /shader|VALIDATE_STATUS|GL_INVALID|ERROR: 0:|context lost|InstancedMesh|LOD/i.test(message.text()))
      errors.push(message.text());
  });
  await page.goto("/?test=1&pooledLodProof=1");
  await page.waitForFunction(() => typeof (window as unknown as { __pooledLodProof?: unknown }).__pooledLodProof === "function");
  const result = await page.evaluate(() => (window as unknown as { __pooledLodProof: Proof }).__pooledLodProof());
  await testInfo.attach("pooled-lod", { body: JSON.stringify(result, null, 2), contentType: "application/json" });
  expect(errors).toEqual([]);
  expect(result.pooled).toBe(true);
  expect(result.levels).toBeGreaterThan(0);
  expect(result.nearLevel).toBe(0);
  expect(result.farLevel).toBeGreaterThan(0);
  // Both draw: the far one's batch is its level's.
  expect(result.nearBrightness).toBeGreaterThan(40);
  expect(result.farBrightness).toBeGreaterThan(40);
});

test("Sphere primitives with levels draw far fewer vertices, batched per level, and a near one exactly as without", async ({ page }, testInfo) => {
  test.setTimeout(120_000);
  const errors: string[] = [];
  page.on("pageerror", (error) => errors.push(error.message));
  await page.goto("/?test=1&pooledLodProof=1");
  await page.waitForFunction(() => typeof (window as unknown as { __primitiveLodProof?: unknown }).__primitiveLodProof === "function");
  const result = await page.evaluate(() => (window as unknown as { __primitiveLodProof: typeof runPrimitiveLodProof }).__primitiveLodProof());
  await testInfo.attach("primitive-lod", { body: JSON.stringify(result, null, 2), contentType: "application/json" });
  console.log(`[primitive-lod] ${JSON.stringify(result)}`);
  expect(errors).toEqual([]);
  // 41 Spheres of 4,624 triangles in one batch; with levels the near one is a batch, and the 40 far ones one for each
  // of the two levels their distances ask for.
  expect(result.full).toEqual({ vertices: 41 * 13_872, draws: 1 });
  expect(result.levelled.draws).toBe(3);
  expect(result.levelled.vertices).toBeLessThan(result.full.vertices / 4);
  // Level 0 is the source: a near Sphere's picture does not change.
  expect(result.near.lit).toBeGreaterThan(5_000);
  expect(result.near).toMatchObject({ full: 13_872, levelled: 13_872, pixels: 0 });
});

test("Foliage and Models too light for levels of their own share them among many: a near view as without, a far one for half the vertices", async ({ page }, testInfo) => {
  test.setTimeout(180_000);
  const errors: string[] = [];
  page.on("pageerror", (error) => errors.push(error.message));
  await page.goto("/?test=1&pooledLodProof=1");
  await page.waitForFunction(() => typeof (window as unknown as { __sharedLodProof?: unknown }).__sharedLodProof === "function");
  // What the stress scene's carpet is made of: 378, 330 and 132 triangles. The plugin Sphere has 960.
  const foliage = ["tree-snow-a", "rocks-medium", "snow-pile"].map((name) => readFileSync(`engine-content/kenney-assets/Holiday Pack/${name}.glb`).toString("base64"));
  const sphere = Buffer.from(encodePrimitiveGlb("Sphere", EDITOR_PRIMITIVES.find(({ name }) => name === "Sphere")!.mesh())).toString("base64");
  // `HAPTIC_LOD_PICTURES`: a folder that receives each view at full detail and with levels.
  const folder = process.env.HAPTIC_LOD_PICTURES;
  const result = await page.evaluate(([models, options]) => (window as unknown as { __sharedLodProof: SharedProof }).__sharedLodProof(models, options),
    [{ foliage, sphere }, { pictures: !!folder }] as const);
  for (const [subject, views] of Object.entries(result)) for (const [view, { full, levelled }] of Object.entries(views)) {
    for (const [label, drawn] of [["before", full], ["after", levelled]] as const) {
      if (folder && drawn.picture) {
        mkdirSync(folder, { recursive: true });
        writeFileSync(`${folder}/${subject}-${view}-${label}.png`, Buffer.from(drawn.picture.split(",")[1]!, "base64"));
      }
      delete drawn.picture;
    }
  }
  await testInfo.attach("shared-lod", { body: JSON.stringify(result, null, 2), contentType: "application/json" });
  console.log(`[shared-lod] ${JSON.stringify(result)}`);
  expect(errors).toEqual([]);
  // Up close the source draws: not a pixel differs.
  expect(result.foliage.near.drawn).toBeGreaterThan(5_000);
  expect(result.foliage.near).toMatchObject({ differing: 0, outline: 0 });
  expect(result.spheres.near.drawn).toBeGreaterThan(5_000);
  expect(result.spheres.near).toMatchObject({ differing: 0, outline: 0 });
  // Far off, half the vertices or fewer. A foliage cell swaps its geometry, so its draws stay as many.
  expect(result.foliage.far.levelled.vertices).toBeLessThanOrEqual(result.foliage.far.full.vertices / 2);
  expect(result.foliage.far.levelled.draws).toBe(result.foliage.far.full.draws);
  expect(result.spheres.far.levelled.vertices).toBeLessThanOrEqual(result.spheres.far.full.vertices / 2);
  // The outline holds: few of the pixels drawn are covered one way and not the other (2.7% of the carpet, 0.8% of the Spheres).
  for (const { far } of [result.foliage, result.spheres]) expect(far.outline / far.drawn).toBeLessThan(0.03);
});

test("Foliage is lit as a placed Model is, on both sides of its Material and mirrored", async ({ page }, testInfo) => {
  test.setTimeout(120_000);
  const errors: string[] = [];
  page.on("pageerror", (error) => errors.push(error.message));
  await page.goto("/?test=1&pooledLodProof=1");
  await page.waitForFunction(() => typeof (window as unknown as { __foliageWindingProof?: unknown }).__foliageWindingProof === "function");
  const model = readFileSync("engine-content/kenney-assets/Holiday Pack/rocks-medium.glb").toString("base64");
  const rows = await page.evaluate((plant) => (window as unknown as { __foliageWindingProof: typeof runFoliageWindingProof }).__foliageWindingProof(plant), model);
  await testInfo.attach("foliage-winding", { body: JSON.stringify(rows, null, 2), contentType: "application/json" });
  console.log(`[foliage-winding] ${JSON.stringify(rows)}`);
  expect(errors).toEqual([]);
  expect(rows).toHaveLength(4);
  // With the winding the wrong way round, the lighting turns every normal inward and the plant draws dark.
  for (const row of rows) {
    const which = `Two Sided ${row.twoSided}, mirrored ${row.mirrored}`;
    expect(row.covered, which).toBeGreaterThan(2_000);
    expect(row.placedBrightness, which).toBeGreaterThan(30);
    expect(row.differing / row.covered, which).toBeLessThan(0.01);
  }
});
