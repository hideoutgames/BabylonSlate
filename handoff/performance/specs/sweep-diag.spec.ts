import { writeFileSync } from "node:fs";
import { test } from "@playwright/test";
import { createFeatureTestProject, openFeatureTestScene, seedEngineSettings, waitForTextureEncodes } from "./feature-test-project";
import { clickPlayAndWaitForOverlay, waitForPlayLoaded } from "./play";
test("diag", async ({ page }) => {
  await seedEngineSettings(page, (s) => { s.viewportIdleHalfRate = false; });
  await createFeatureTestProject(page); await waitForTextureEncodes(page);
  await openFeatureTestScene(page, (process.env.SWEEP_SCENE ?? "stress") as "stress");
  await clickPlayAndWaitForOverlay(page); await waitForPlayLoaded(page, 180_000);
  const rows: unknown[] = [];
  for (let i = 0; i < 25; i++) {
    rows.push(await page.evaluate(() => {
      const host = (globalThis as unknown as { __hapticPlayTest?: { rendering: () => Record<string, any> | null; tickIndex: () => number } }).__hapticPlayTest;
      const r = host?.rendering();
      return { at: Math.round(performance.now()), tick: host?.tickIndex(), ...r?.presentation, cpu: r?.cpuMs, draws: r?.drawCalls, passes: r?.drawPassMs, back: r?.frameBackpressure?.skipped, inFlight: r?.frameBackpressure?.inFlight, w: r?.width, blockers: r?.rendererWork?.readinessBlockers };
    }));
    await page.waitForTimeout(1000);
  }
  await page.getByTestId("play-canvas").screenshot({ path: process.env.HAPTIC_PERF_OUT + ".png", timeout: 60_000 }).catch(() => {});
  writeFileSync(process.env.HAPTIC_PERF_OUT!, JSON.stringify(rows));
});
