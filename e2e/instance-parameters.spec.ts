import { expect, test } from "@playwright/test";
import type { runInstanceParametersProof, runInstanceRandomProof } from "../apps/editor/src/testing/instance-parameters-proof";
import { SOFTWARE_GL_ARGS } from "./software-gl";

test.use({ launchOptions: { args: SOFTWARE_GL_ARGS } });

type Proof = typeof runInstanceParametersProof;

/** The index of the largest of a pixel's red, green and blue. */
const dominant = ([r, g, b]: number[]) => [r!, g!, b!].indexOf(Math.max(r!, g!, b!));

test("pooled crates each draw their own per-instance Tint, and a plain mesh the Material's", async ({ page }, testInfo) => {
  test.setTimeout(120_000);
  const errors: string[] = [];
  page.on("pageerror", (error) => errors.push(error.message));
  page.on("console", (message) => {
    if (["error", "warning"].includes(message.type()) &&
      /shader|VALIDATE_STATUS|GL_INVALID|ERROR: 0:|context lost|attribute/i.test(message.text()))
      errors.push(message.text());
  });
  await page.goto("/?test=1&instanceParametersProof=1");
  await page.waitForFunction(() => typeof (window as unknown as { __instanceParametersProof?: unknown }).__instanceParametersProof === "function");
  const result = await page.evaluate(() =>
    (window as unknown as { __instanceParametersProof: Proof }).__instanceParametersProof());
  await testInfo.attach("instance-parameters", { body: JSON.stringify(result, null, 2), contentType: "application/json" });
  expect(errors).toEqual([]);
  // Red, green and blue crates; a grey plain box (the Material's Tint).
  expect(result.crates.map(dominant)).toEqual([0, 1, 2]);
  const [r, g, b] = result.plain;
  expect(Math.max(r!, g!, b!) - Math.min(r!, g!, b!)).toBeLessThan(12);
  expect(r).toBeGreaterThan(40);
  // The crates share one group source.
  expect(result.sources).toBe(1);
});

test("Per Instance Random draws the number each object has, in a group, alone, as an instance and as a plant", async ({ page }) => {
  test.setTimeout(120_000);
  await page.goto("/?test=1&instanceParametersProof=1");
  await page.waitForFunction(() => typeof (window as unknown as { __instanceRandomProof?: unknown }).__instanceRandomProof === "function");
  const { objects, glError } = await page.evaluate(() => (window as unknown as { __instanceRandomProof: typeof runInstanceRandomProof }).__instanceRandomProof());
  expect(glError).toBe(0);
  expect(objects.map(({ kind }) => kind)).toEqual([...Array<string>(4).fill("crate"), "plain", "plain", ...Array<string>(4).fill("plant")]);
  for (const { kind, drawn: [number, green], told } of objects) {
    expect(Math.abs(number! - told), `${kind}: ${number} for ${told}`).toBeLessThan(0.012);
    // The Material's value of a parameter marked Per Instance, which a plant has like any other object.
    expect(Math.abs(green! - 0.5), `${kind}: ${green} for 0.5`).toBeLessThan(0.012);
  }
  // No two have the same.
  expect(new Set(objects.map(({ told }) => told)).size).toBe(10);
});
