import { expect, test } from "@playwright/test";
import type { runWorldTangentProof } from "../apps/editor/src/testing/world-tangent-proof";
import { SOFTWARE_GL_ARGS } from "./software-gl";

test.use({ launchOptions: { args: SOFTWARE_GL_ARGS } });

const degrees = (a: readonly number[], b: readonly number[]) => {
  const dot = a.reduce((sum, value, axis) => sum + value * b[axis]!, 0);
  return Math.acos(Math.min(1, Math.max(-1, dot / Math.hypot(...a) / Math.hypot(...b)))) * 180 / Math.PI;
};

test("World Tangent points toward growing U on a mesh without tangents, as on the same mesh with them", async ({ page }) => {
  test.setTimeout(120_000);
  await page.goto("/?test=1&worldTangentProof=1");
  await page.waitForFunction(() => typeof (window as unknown as { __worldTangentProof?: unknown }).__worldTangentProof === "function");
  const shapes = await page.evaluate(() => (window as unknown as { __worldTangentProof: typeof runWorldTangentProof }).__worldTangentProof());
  expect(shapes.length).toBe(10);
  for (const { name, flat, towardU, derived, supplied } of shapes) derived.forEach((tangent, spot) => {
    // Eight bits a channel, over -1 to 1.
    expect.soft(Math.hypot(...tangent), `${name}, spot ${spot}: length`).toBeCloseTo(1, 1);
    if (flat) expect.soft(degrees(tangent, towardU), `${name}, spot ${spot}: from growing U`).toBeLessThan(1.5);
    // A sphere's stored tangents are interpolated over its triangles.
    expect.soft(degrees(tangent, supplied[spot]!), `${name}, spot ${spot}: from the stored tangent`).toBeLessThan(flat ? 1.5 : 5);
  });
});
