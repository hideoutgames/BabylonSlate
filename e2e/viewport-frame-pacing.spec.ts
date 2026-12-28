import { expect, test, type Page, type TestInfo } from "@playwright/test";
import { openMinimalTestProject } from "./minimal-project";
import { openMainScene } from "./open-test-project";
import { SOFTWARE_GL_ARGS } from "./software-gl";

test.use({ launchOptions: { args: SOFTWARE_GL_ARGS } });

type Pacing = { ms: number; drawnAt: number[]; waited: number; pageAsked: number; engineAsked: number; pacing: string | null; halfRate: boolean };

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

/** An animation frame for each frame drawn, or due and waiting, not one for each refresh: half of those would draw nothing. */
async function expectPaced(testInfo: TestInfo, name: string, seen: Pacing): Promise<void> {
  await testInfo.attach(name, { contentType: "application/json", body: JSON.stringify(seen) });
  expect(seen.pacing).toBe("timer");
  expect(seen.drawnAt.length).toBeGreaterThan(3);
  expect(seen.engineAsked).toBeLessThanOrEqual((seen.drawnAt.length + seen.waited) * 1.3);
}

test("a viewport under a cap, or idle at half rate, asks only for the animation frames it draws in", async ({ page }, testInfo) => {
  test.setTimeout(180_000);
  await openMinimalTestProject(page);
  await openMainScene(page);
  const pacing = async () => { const { pacing, halfRate } = await measure(page, 50); return { pacing, halfRate }; };

  await frameRate(page, 30, false);
  await expect.poll(pacing, { timeout: 60_000 }).toEqual({ pacing: "timer", halfRate: false });
  await expectPaced(testInfo, "cap-30", await measure(page, 2000));

  // Flying steps with the viewport's frames: its loop asks the page for none of its own.
  await page.getByTestId("viewport-canvas").hover();
  const parked = await camera(page);
  await page.keyboard.down("KeyW");
  const flying = await measure(page, 2000);
  await page.keyboard.up("KeyW");
  const landed = await camera(page);
  expect(landed).not.toBe(parked);
  await expectPaced(testInfo, "cap-30-flying", flying);
  expect(flying.pageAsked - flying.engineAsked).toBeLessThan(flying.drawnAt.length / 2);
  await measure(page, 300);
  expect(await camera(page)).toBe(landed);

  await frameRate(page, 60, true);
  await page.mouse.move(1, 1);
  await expect.poll(pacing, { timeout: 60_000 }).toEqual({ pacing: "timer", halfRate: true });
  await expectPaced(testInfo, "cap-60-idle", await measure(page, 2000));

  // Input ends the wait and the half rate: the viewport is back on every refresh, and draws.
  await page.getByTestId("viewport-canvas").hover();
  const active = await measure(page, 300);
  expect({ pacing: active.pacing, halfRate: active.halfRate }).toEqual({ pacing: "everyFrame", halfRate: false });
  expect(active.drawnAt.length).toBeGreaterThan(0);
});
