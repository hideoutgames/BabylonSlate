import { expect, test } from "@playwright/test";
import type { runPooledLodProof, runPrimitiveLodProof } from "../apps/editor/src/testing/pooled-lod-proof";

type Proof = typeof runPooledLodProof;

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
  // 41 Spheres of 4,624 triangles in one batch; with levels the near one and the 40 far ones are a batch each.
  expect(result.full).toEqual({ vertices: 41 * 13_872, draws: 1 });
  expect(result.levelled.draws).toBe(2);
  expect(result.levelled.vertices).toBeLessThan(result.full.vertices / 4);
  // Level 0 is the source: a near Sphere's picture does not change.
  expect(result.near.lit).toBeGreaterThan(5_000);
  expect(result.near).toMatchObject({ full: 13_872, levelled: 13_872, pixels: 0 });
});
