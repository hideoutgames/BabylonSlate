import { expect, test, type Page } from "@playwright/test";
import { openMinimalTestProject } from "./minimal-project";
import { openMainScene } from "./open-test-project";
import { SOFTWARE_GL_ARGS } from "./software-gl";

if (process.env.HAPTIC_RENDER_NATIVE_GPU !== "1" || process.env.CI)
  test.use({ launchOptions: { args: SOFTWARE_GL_ARGS } });

type Diagnostics = { presentation: { drawn: number }; frameAdmission: { still: boolean; halfRate: boolean } };
const read = (page: Page) => page.evaluate(() => {
  const host = globalThis as unknown as { __hapticViewportTest?: { presentationDiagnostics(): Diagnostics | null } };
  const diagnostics = host.__hapticViewportTest?.presentationDiagnostics();
  return { drawn: diagnostics?.presentation.drawn ?? 0, still: diagnostics?.frameAdmission.still === true };
});
const waitForStill = (page: Page) =>
  expect.poll(async () => (await read(page)).still, { timeout: 60_000, intervals: [250] }).toBe(true);
/** The view canvas's pixels, hashed. */
const picture = (page: Page) => page.getByTestId("viewport-canvas").evaluate(async (canvas: HTMLCanvasElement) => {
  const copy = document.createElement("canvas");
  copy.width = canvas.width;
  copy.height = canvas.height;
  const context = copy.getContext("2d")!;
  context.drawImage(canvas, 0, 0);
  const digest = await crypto.subtle.digest("SHA-256", context.getImageData(0, 0, copy.width, copy.height).data);
  return Array.from(new Uint8Array(digest), (byte) => byte.toString(16).padStart(2, "0")).join("");
});

test("an idle viewport where nothing moves holds its picture, and draws again on an edit", async ({ page }) => {
  await openMinimalTestProject(page);
  await openMainScene(page);
  await waitForStill(page);

  // One check a second instead of thirty frames; a slow runner's own pace cannot pass for it, as a check is due only then.
  const before = await read(page);
  const held = await picture(page);
  await page.waitForTimeout(4000);
  const after = await read(page);
  expect(after.still).toBe(true);
  expect(after.drawn - before.drawn).toBeLessThanOrEqual(5);
  expect(after.drawn - before.drawn).toBeGreaterThanOrEqual(1);
  // The checks drew the picture the view held.
  expect(await picture(page)).toBe(held);

  // An edit draws at once, a new picture, and the view comes to rest on it.
  expect(await page.evaluate(() => (globalThis as unknown as { __hapticViewportTest: { commitGizmoNudge(): Promise<boolean> } })
    .__hapticViewportTest.commitGizmoNudge())).toBe(true);
  await expect.poll(async () => (await read(page)).drawn - after.drawn, { timeout: 15_000 }).toBeGreaterThan(5);
  await waitForStill(page);
  expect(await picture(page)).not.toBe(held);
});
