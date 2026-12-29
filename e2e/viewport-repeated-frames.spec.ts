import { expect, test, type Page } from "@playwright/test";
import { canvasShot, expectSamePicture, takePicture } from "./canvas-pixels";
import { openMinimalTestProject } from "./minimal-project";
import { openMainScene } from "./open-test-project";
import { SOFTWARE_GL_ARGS } from "./software-gl";

if (process.env.HAPTIC_RENDER_NATIVE_GPU !== "1" || process.env.CI)
  test.use({ launchOptions: { args: SOFTWARE_GL_ARGS } });

type Repeats = { repeated: number; holding: boolean; ended: string | null };
const read = (page: Page) => page.evaluate(() => {
  const host = globalThis as unknown as { __hapticViewportTest?: { presentationDiagnostics(): { presentation: { drawn: number }; repeatedFrames: Repeats } | null } };
  const diagnostics = host.__hapticViewportTest?.presentationDiagnostics();
  return { drawn: diagnostics?.presentation.drawn ?? 0, ...(diagnostics?.repeatedFrames ?? { repeated: 0, holding: false, ended: null }) };
});
const waitForHold = (page: Page) =>
  expect.poll(async () => (await read(page)).holding, { timeout: 90_000, intervals: [250] }).toBe(true);
/** WebGL draws, clears and copies the page makes over `ms`. */
const submitted = (page: Page, ms: number) => page.evaluate(async (duration) => {
  const proto = WebGL2RenderingContext.prototype as unknown as Record<string, (...args: unknown[]) => unknown>;
  const names = ["clear", "drawArrays", "drawElements", "drawArraysInstanced", "drawElementsInstanced", "blitFramebuffer", "bufferSubData"];
  const originals = names.map((name) => proto[name]!);
  let calls = 0;
  names.forEach((name, index) => { proto[name] = function (this: unknown, ...args: unknown[]) { calls += 1; return originals[index]!.apply(this, args); }; });
  await new Promise((resolve) => setTimeout(resolve, duration));
  names.forEach((name, index) => { proto[name] = originals[index]!; });
  return calls;
}, ms);

test("an idle viewport runs every frame and submits none that repeats the last, and shows an edit as it is made", async ({ page }) => {
  test.setTimeout(180_000);
  await openMinimalTestProject(page);
  await openMainScene(page);
  await waitForHold(page);

  const before = await read(page);
  expect(await submitted(page, 1500)).toBe(0);
  const after = await read(page);
  // The view went on: every frame it drew meanwhile repeated the one before.
  expect(after.drawn).toBeGreaterThan(before.drawn + 5);
  expect(after.repeated - before.repeated).toBe(after.drawn - before.drawn);

  // Anything done to the view has every frame submitted again: the same picture as the one held.
  const canvas = page.getByTestId("viewport-canvas");
  const held = await takePicture(canvas, () => read(page));
  await canvas.hover();
  expect((await read(page)).holding).toBe(false);
  await page.mouse.move(1, 1);
  await waitForHold(page);
  await expectSamePicture(canvas, held, await takePicture(canvas, () => read(page)));

  // An edit shows, and the view comes to rest on it.
  expect(await page.evaluate(() => (globalThis as unknown as { __hapticViewportTest: { commitGizmoNudge(): Promise<boolean> } })
    .__hapticViewportTest.commitGizmoNudge())).toBe(true);
  await expect.poll(async () => (await canvasShot(canvas)).equals(held.png), { timeout: 15_000 }).toBe(false);
  await waitForHold(page);
  expect((await canvasShot(canvas)).equals(held.png)).toBe(false);
});
