import { expect, test, type Page, type TestInfo } from "@playwright/test";
import { openMinimalTestProject } from "./minimal-project";
import { openMainScene } from "./open-test-project";
import { SOFTWARE_GL_ARGS } from "./software-gl";

test.use({ launchOptions: { args: SOFTWARE_GL_ARGS } });

type Pacing = { ms: number; drawnAt: number[]; waited: number; pageAsked: number; engineAsked: number; pacing: string | null; halfRate: boolean; frameCap: number };

const measure = (page: Page, ms: number) => page.evaluate((duration) =>
  (globalThis as unknown as { __hapticViewportTest: { measureFramePacing(ms: number): Promise<Pacing> } }).__hapticViewportTest.measureFramePacing(duration), ms);

async function frameRate(page: Page, cap: number, idleHalfRate: boolean): Promise<void> {
  await page.getByTestId("settings-menu").click();
  await page.getByTestId("engine-settings").click();
  await page.getByTestId("engine-settings-modal-category-viewport").click();
  const field = page.getByTestId("setting-frame-cap");
  await field.fill(String(cap));
  await field.press("Enter");
  const half = page.getByTestId("setting-viewport-idle-half-rate");
  if ((await half.getAttribute("aria-checked")) !== String(idleHalfRate)) await half.click();
  await expect(half).toHaveAttribute("aria-checked", String(idleHalfRate));
  await page.keyboard.press("Escape");
  await expect(page.getByTestId("engine-settings-modal-category-viewport")).toHaveCount(0);
}

const camera = (page: Page) => page.evaluate(() => JSON.stringify(
  (globalThis as unknown as { __hapticViewportTest: { editorCameraPose(): unknown } }).__hapticViewportTest.editorCameraPose()));

/**
 * Waits for a second in which the viewport, at `state` as it ends, asked for an animation frame for each frame it drew
 * (or that was due and waited), not one for each refresh, and the rest of the page for few. Any such second will do: a
 * machine that stalls through one has the next, while a viewport that took every animation frame, or a held control
 * with a loop of its own, asks for several times as many as it draws in all of them.
 */
async function expectPaced(page: Page, testInfo: TestInfo, name: string, state: { frameCap: number; halfRate: boolean }): Promise<void> {
  let seen: Pacing | null = null;
  try {
    await expect.poll(async () => {
      seen = await measure(page, 1000);
      const due = seen.drawnAt.length + seen.waited;
      return { pacing: seen.pacing, frameCap: seen.frameCap, halfRate: seen.halfRate, draws: seen.drawnAt.length > 3,
        asksForItsOwn: seen.engineAsked <= due * 1.3, pageAsksForFew: seen.pageAsked - seen.engineAsked <= due / 2 };
    }, { timeout: 60_000, intervals: [0] }).toEqual({ pacing: "timer", ...state, draws: true, asksForItsOwn: true, pageAsksForFew: true });
  } finally {
    await testInfo.attach(name, { contentType: "application/json", body: JSON.stringify(seen) });
  }
}

test("a viewport under a cap, or idle at half rate, asks only for the animation frames it draws in", async ({ page }, testInfo) => {
  test.setTimeout(300_000);
  await openMinimalTestProject(page);
  await openMainScene(page);

  // Every fourth refresh: still two, so still on a timer, should a slow machine be measured at half its display's rate.
  await frameRate(page, 15, false);
  await expectPaced(page, testInfo, "capped", { frameCap: 15, halfRate: false });

  // Flying steps with the viewport's frames: its loop asks the page for none of its own.
  await page.getByTestId("viewport-canvas").hover();
  const parked = await camera(page);
  await page.keyboard.down("KeyW");
  await expect.poll(() => camera(page), { timeout: 60_000 }).not.toBe(parked);
  await expectPaced(page, testInfo, "capped-flying", { frameCap: 15, halfRate: false });
  await page.keyboard.up("KeyW");
  // Released, no frame moves it on, however many are drawn.
  const landed = await camera(page);
  await measure(page, 300);
  expect(await camera(page)).toBe(landed);

  await frameRate(page, 60, true);
  await page.mouse.move(1, 1);
  await expectPaced(page, testInfo, "idle", { frameCap: 60, halfRate: true });

  // Input ends the wait and the half rate at once, and the viewport draws.
  expect(await page.evaluate(() => (globalThis as unknown as { __hapticViewportTest: { inputOverIdle(limitMs: number): Promise<unknown> } })
    .__hapticViewportTest.inputOverIdle(60_000))).toEqual({
    before: { pacing: "timer", halfRate: true }, after: { pacing: "everyFrame", halfRate: false }, drew: true,
  });
});
