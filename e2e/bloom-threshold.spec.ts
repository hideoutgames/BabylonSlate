import { expect, test } from "@playwright/test";
import type { runBloomThresholdProof } from "../apps/editor/src/testing/bloom-threshold-proof";
import { SOFTWARE_GL_ARGS } from "./software-gl";

test.use({ launchOptions: { args: SOFTWARE_GL_ARGS } });

type Proof = typeof runBloomThresholdProof;

// A new 3D project's Bloom starts at a threshold of 1, and white can reach it as exactly 1: it must not glow, whichever
// of the two highlight extracts the view draws with.
for (const fogged of [false, true]) {
  test(`Bloom takes light brighter than its threshold, not light exactly at it${fogged ? ", with volumetric lighting" : ""}`, async ({ page }) => {
    test.setTimeout(120_000);
    const errors: string[] = [];
    page.on("pageerror", (error) => errors.push(error.message));
    page.on("console", (message) => {
      if (["error", "warning"].includes(message.type()) && /shader|VALIDATE_STATUS|GL_INVALID|ERROR: 0:|context lost/i.test(message.text())) errors.push(message.text());
    });
    await page.goto("/?test=1&bloomThresholdProof=1");
    await page.waitForFunction(() => typeof (window as unknown as { __bloomThresholdProof?: unknown }).__bloomThresholdProof === "function");
    const draw = (level: number) => page.evaluate(({ level, fogged }) =>
      (window as unknown as { __bloomThresholdProof: Proof }).__bloomThresholdProof(level, fogged), { level, fogged });
    const at = await draw(1);
    const above = await draw(1.05);
    console.log(`bloom threshold${fogged ? " (fogged)" : ""}: ${JSON.stringify({ at, above })}`);
    expect(errors).toEqual([]);
    expect([at.extract, above.extract]).toEqual(fogged ? ["fogged", "fogged"] : ["plain", "plain"]);
    expect(at.beside).toBe(0);
    expect(at.slab).toBeGreaterThan(200);
    // Only a little brighter than the threshold already glows: it has no soft edge.
    expect(above.beside).toBeGreaterThan(40);
  });
}
