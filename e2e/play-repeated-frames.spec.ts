import { expect, test, type Page } from "@playwright/test";
import { openMinimalTestProject } from "./minimal-project";
import { clickPlayAndWaitForOverlay, runConsoleCommand, waitForPlayLoaded } from "./play";
import { SOFTWARE_GL_ARGS } from "./software-gl";

if (process.env.HAPTIC_RENDER_NATIVE_GPU !== "1" || process.env.CI)
  test.use({ launchOptions: { args: SOFTWARE_GL_ARGS } });

type Repeats = { repeated: number; holding: boolean; ended: string | null };
const read = (page: Page) => page.evaluate(() => {
  const host = globalThis as unknown as { __hapticPlayTest: { tickIndex(): number; rendering(): { presentation: { drawn: number }; repeatedFrames: Repeats } } };
  const { presentation, repeatedFrames } = host.__hapticPlayTest.rendering();
  return { drawn: presentation.drawn, ticks: host.__hapticPlayTest.tickIndex(), ...repeatedFrames };
});
const waitForHold = (page: Page) =>
  expect.poll(async () => (await read(page)).holding, { timeout: 90_000, intervals: [250] }).toBe(true);
/** WebGL draws and clears the page makes over `ms`. */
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

test("a game at rest runs every frame and submits none that repeats the last, with the same picture", async ({ page }) => {
  test.setTimeout(180_000);
  await openMinimalTestProject(page);
  await clickPlayAndWaitForOverlay(page);
  await waitForPlayLoaded(page);
  await waitForHold(page);

  const before = await read(page);
  expect(await submitted(page, 1500)).toBe(0);
  const after = await read(page);
  // The game and its view went on: every frame drawn meanwhile repeated the one before.
  expect(after.ticks).toBeGreaterThan(before.ticks + 5);
  expect(after.drawn).toBeGreaterThan(before.drawn + 5);
  expect(after.repeated - before.repeated).toBe(after.drawn - before.drawn);

  // The probe has every frame submitted: the same picture as the one held.
  const canvas = page.getByTestId("play-canvas");
  const held = await canvas.screenshot();
  await runConsoleCommand(page, "gpuprobe on");
  await expect.poll(async () => (await read(page)).holding).toBe(false);
  expect(await submitted(page, 1500)).toBeGreaterThan(0);
  expect((await canvas.screenshot()).equals(held)).toBe(true);
  await runConsoleCommand(page, "gpuprobe off");
  await waitForHold(page);

  // Turned off for the session: every frame is submitted, for longer than an attempt waits, until it is on again.
  await runConsoleCommand(page, "holdframes off");
  await expect.poll(async () => await read(page)).toMatchObject({ holding: false, ended: "turned off" });
  const off = await read(page);
  expect(await submitted(page, 5000)).toBeGreaterThan(0);
  expect((await read(page)).repeated).toBe(off.repeated);
  expect((await canvas.screenshot()).equals(held)).toBe(true);
  await runConsoleCommand(page, "holdframes on");
  await waitForHold(page);
});
