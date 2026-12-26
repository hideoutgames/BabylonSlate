import { expect, test } from "@playwright/test";
import type { runWaterJunctionProof, runWaterSeamProof } from "../apps/editor/src/testing/water-seam-proof";
import { SOFTWARE_GL_ARGS } from "./software-gl";

test.use({ launchOptions: { args: SOFTWARE_GL_ARGS } });

const background = (pixels: number[], index: number) => pixels[index]! > 200 && pixels[index + 1]! < 60 && pixels[index + 2]! > 200;
const ocean = (pixels: number[], index: number) => pixels[index + 2]! > pixels[index]! + 60 && pixels[index + 2]! > pixels[index + 1]! + 60;

test("Global Water and an Ocean meet without a gap, and Global Water has no crack, from near and far", async ({ page }, testInfo) => {
  test.setTimeout(180_000);
  const errors: string[] = [];
  page.on("pageerror", (error) => errors.push(error.message));
  page.on("console", (message) => {
    if (["error", "warning"].includes(message.type()) &&
      /shader|VALIDATE_STATUS|GL_INVALID|ERROR: 0:|context lost|fatal error/i.test(message.text())) errors.push(message.text());
  });
  await page.goto("/?test=1&waterSeamProof=1");
  await page.waitForFunction(() => typeof (window as unknown as { __waterSeamProof?: unknown }).__waterSeamProof === "function");
  const result = await page.evaluate(() =>
    (window as unknown as { __waterSeamProof: typeof runWaterSeamProof }).__waterSeamProof());
  await testInfo.attach("water-seam-proof", { body: JSON.stringify(result), contentType: "application/json" });
  expect(errors).toEqual([]);
  for (const view of result.views) {
    let gaps = 0, changed = 0, blue = 0;
    const where: string[] = [];
    for (let index = 0; index < view.first.length; index += 4) {
      const x = (index / 4) % result.width, y = Math.floor(index / 4 / result.width);
      if (ocean(view.first, index)) blue++;
      if (ocean(view.first, index) !== ocean(view.second, index)) changed++;
      // Every view sees water only, out to the top of the frame: any background is a gap between the bodies or a
      // crack in Global Water's far cells, where its columns converge on the vanishing point.
      if (background(view.first, index) || background(view.second, index)) {
        gaps++;
        if (where.length < 12) where.push(`${x},${y}`);
      }
    }
    const at = `${view.camera.join(", ")}: ${where.join(" ")} (Ocean corners ${view.corners.map((c) => c.join(",")).join(" ")})`;
    expect(blue, at).toBeGreaterThan(0);
    expect(gaps, at).toBe(0);
    // Nothing moves between the two draws: the seam does not flicker.
    expect(changed, at).toBe(0);
  }
});

for (const junction of ["sea", "river"] as const) for (const antiAliasing of ["low", "high"] as const) {
  test(`${junction === "sea" ? "an Ocean and the sea around it" : "a River and the Lake it ends in"} draw every pixel once, ${antiAliasing === "high" ? "multisampled" : "one sample a pixel"}`, async ({ page }, testInfo) => {
    test.setTimeout(240_000);
    const errors: string[] = [];
    page.on("pageerror", (error) => errors.push(error.message));
    page.on("console", (message) => {
      if (["error", "warning"].includes(message.type()) &&
        /shader|VALIDATE_STATUS|GL_INVALID|ERROR: 0:|context lost|fatal error/i.test(message.text())) errors.push(message.text());
    });
    await page.goto("/?test=1&waterSeamProof=1");
    await page.waitForFunction(() => typeof (window as unknown as { __waterJunctionProof?: unknown }).__waterJunctionProof === "function");
    const result = await page.evaluate(([junction, antiAliasing]) =>
      (window as unknown as { __waterJunctionProof: typeof runWaterJunctionProof }).__waterJunctionProof(junction, antiAliasing), [junction, antiAliasing] as const);
    expect(errors).toEqual([]);
    const report: string[] = [];
    let wrong = 0;
    for (const { view, time, pixels } of result.views) {
      // Water drawn once is the frame's commonest colour. The background is magenta and the water green: less green is a
      // gap (a multisampled pixel can miss one sample of four), more is water drawn twice.
      const counts = new Map<number, number>();
      for (let i = 1; i < pixels.length; i += 4) counts.set(pixels[i]!, (counts.get(pixels[i]!) ?? 0) + 1);
      const [once, share] = [...counts].reduce((best, entry) => entry[1] > best[1] ? entry : best);
      const at: string[] = [];
      let gaps = 0, twice = 0;
      for (let i = 1; i < pixels.length; i += 4) {
        const difference = pixels[i]! - once;
        if (Math.abs(difference) <= 8) continue;
        if (difference < 0) gaps++; else twice++;
        if (at.length < 8) at.push(`${(i >> 2) % result.width},${Math.floor((i >> 2) / result.width)}`);
      }
      expect(once, "the view shows water").toBeGreaterThan(60);
      expect(share, "the view is water throughout").toBeGreaterThan(pixels.length / 4 * 0.9);
      wrong += gaps + twice;
      report.push(`${view.position.join(", ")} at ${time} s: ${gaps} gaps, ${twice} drawn twice: ${at.join(" ")}`);
    }
    await testInfo.attach("water-junction", { body: report.join("\n"), contentType: "text/plain" });
    // Two interpolated positions leave a rare pixel to both bodies.
    expect(wrong, report.join("\n")).toBeLessThanOrEqual(result.views.length);
  });
}
