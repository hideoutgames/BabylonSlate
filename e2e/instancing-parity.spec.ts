import { expect, test } from "@playwright/test";
import type { runInstancingParityProof, runMovingCrowdProof } from "../apps/editor/src/testing/instancing-parity-proof";
import { SOFTWARE_GL_ARGS } from "./software-gl";

test.use({ launchOptions: { args: SOFTWARE_GL_ARGS } });

type Proof = typeof runInstancingParityProof;

/** The largest channel difference between two captures, and how many pixels differ by more than one step. */
function compare(a: number[], b: number[]) {
  let max = 0;
  let over = 0;
  for (let pixel = 0; pixel < a.length / 4; pixel++) {
    let worst = 0;
    for (let channel = 0; channel < 3; channel++) worst = Math.max(worst, Math.abs(a[pixel * 4 + channel]! - b[pixel * 4 + channel]!));
    max = Math.max(max, worst);
    if (worst > 1) over++;
  }
  return { max, over };
}

test("pooled primitives draw the same image as meshes of their own, in fewer draws", async ({ page }, testInfo) => {
  test.setTimeout(180_000);
  const errors: string[] = [];
  page.on("pageerror", (error) => errors.push(error.message));
  page.on("console", (message) => {
    if (["error", "warning"].includes(message.type()) &&
      /shader|VALIDATE_STATUS|GL_INVALID|ERROR: 0:|context lost|fatal error|InstancedMesh/i.test(message.text()))
      errors.push(message.text());
  });
  await page.goto("/?test=1&instancingParityProof=1");
  await page.waitForFunction(() => typeof (window as unknown as { __instancingParityProof?: unknown }).__instancingParityProof === "function");
  const result = await page.evaluate(() =>
    (window as unknown as { __instancingParityProof: Proof }).__instancingParityProof());
  const report = {
    draws: result.draws, pool: result.pool,
    ...Object.fromEntries(Object.entries(result.unpooled).map(([name, pixels]) => [name, compare(pixels, result.pooled[name]!)])),
  };
  // Each change shows: a frame that kept the last one's image would match in both runs.
  const steps = Object.keys(result.unpooled).slice(2);
  const unchanged = steps.slice(1).filter((name, index) => compare(result.pooled[steps[index]!]!, result.pooled[name]!).over === 0);
  await testInfo.attach("instancing-parity", { body: JSON.stringify(report, null, 2), contentType: "application/json" });
  console.log(JSON.stringify(report));
  expect(errors).toEqual([]);
  // Shading, shadows (casting and receiving) and occlusion culling are the same within one step of a channel.
  for (const name of Object.keys(result.unpooled)) expect(report, name).toMatchObject({ [name]: { over: 0 } });
  expect(steps.length).toBe(11);
  expect(unchanged).toEqual([]);
  // Three shapes and two Materials: one batch per group, so far fewer draws, in the shadow maps too.
  expect(report.pool.pooled).toBe(36);
  expect(report.pool.groups).toBeLessThanOrEqual(6);
  expect(report.draws.pooled.visible).toBeLessThan(report.draws.unpooled.visible);
  expect(report.draws.pooled.occluded).toBeLessThanOrEqual(report.draws.unpooled.occluded);
});

test("a crowd that walked to its places draws the image of one built standing there", async ({ page }, testInfo) => {
  test.setTimeout(180_000);
  const errors: string[] = [];
  page.on("pageerror", (error) => errors.push(error.message));
  await page.goto("/?test=1&instancingParityProof=1");
  await page.waitForFunction(() => typeof (window as unknown as { __movingCrowdProof?: unknown }).__movingCrowdProof === "function");
  const { walked, stood, started, checked } = await page.evaluate(() =>
    (window as unknown as { __movingCrowdProof: typeof runMovingCrowdProof }).__movingCrowdProof());
  const report = {
    walked: { ...compare(walked.pixels, stood.pixels), ...walked.work }, checked: { ...compare(checked.pixels, stood.pixels), ...checked.work },
    walk: compare(started.pixels, stood.pixels),
  };
  await testInfo.attach("moving-crowd", { body: JSON.stringify(report, null, 2), contentType: "application/json" });
  console.log(JSON.stringify(report));
  expect(errors).toEqual([]);
  // The walk shows, and the frame that ends it draws every crate and shadow where it stands.
  expect(report.walk.over).toBeGreaterThan(500);
  expect(report.walked.over).toBe(0);
  expect(report.checked.over).toBe(0);
  // Every caster was read by its move alone, the cull asked each mesh, and no kept answer was stale.
  expect(report.walked.moved).toBeGreaterThanOrEqual(720 * 12);
  expect(report.walked.directFrames).toBeGreaterThan(0);
  for (const work of [walked.work, checked.work]) expect(work).toMatchObject({ heals: 0, mismatches: 0, missedKinds: [], cullHeals: 0, leanHeals: 0 });
});
