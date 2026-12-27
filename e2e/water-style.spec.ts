import { expect, test } from "@playwright/test";
import type { runWaterStyleProof } from "../apps/editor/src/testing/water-style-proof";
import { WATER_STYLE_IDS, type QualityLevel } from "../packages/core/src/index";
import { SOFTWARE_GL_ARGS } from "./software-gl";

test.use({ launchOptions: { args: SOFTWARE_GL_ARGS } });

for (const quality of ["low", "medium"] as const satisfies readonly QualityLevel[]) {
  test(`every Water Style draws at ${quality}, and no frame of a switch in Play loses water`, async ({ page }, testInfo) => {
    test.setTimeout(300_000);
    const errors: string[] = [];
    page.on("pageerror", (error) => errors.push(error.message));
    page.on("console", (message) => {
      if (["error", "warning"].includes(message.type()) &&
        /shader|VALIDATE_STATUS|GL_INVALID|ERROR: 0:|context lost|fatal error|too small/i.test(message.text())) errors.push(message.text());
    });
    await page.goto("/?test=1&waterStyleProof=1");
    await page.waitForFunction(() => typeof (window as unknown as { __waterStyleProof?: unknown }).__waterStyleProof === "function");
    const styles = [...WATER_STYLE_IDS, WATER_STYLE_IDS[0]!];
    const result = await page.evaluate(([styles, quality]) =>
      (window as unknown as { __waterStyleProof: typeof runWaterStyleProof }).__waterStyleProof(styles, quality), [styles, quality] as const);
    await testInfo.attach("water-style-proof", { body: JSON.stringify(result), contentType: "application/json" });
    expect({ errors, glErrors: result.glErrors, bare: result.bare }).toEqual({ errors: [], glErrors: [], bare: 0 });
    for (const entry of result.switches) {
      // The water it had stays, unchanged, until the new style's programs are there; then the style draws within frames.
      expect.soft({
        style: entry.style, undrawn: entry.undrawn, bare: entry.bare, waited: entry.waited,
        unchangedWhileHeld: entry.heldDifference <= 2, changed: entry.changedAfter >= 0,
      }, JSON.stringify(entry)).toEqual({ style: entry.style, undrawn: 0, bare: 0, waited: true, unchangedWhileHeld: true, changed: true });
    }
    expect(result.interruptedAfter, "a view rebuilt during a switch still gets the style").toBeGreaterThanOrEqual(0);
    // Each style draws its own water.
    const colors = result.switches.map(({ style, color }) => ({ style, color }));
    for (const [index, { style, color }] of colors.entries()) for (const other of colors.slice(index + 1)) {
      const apart = Math.max(...color.map((value, channel) => Math.abs(value - other.color[channel]!)));
      expect.soft(apart, `${style} and ${other.style}: ${color.join(", ")} and ${other.color.join(", ")}`).toBeGreaterThan(4);
    }
  });
}
