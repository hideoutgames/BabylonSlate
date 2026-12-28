import { expect, test, type Page } from "@playwright/test";
import { expectSamePicture, takePicture } from "./canvas-pixels";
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
  const held = await takePicture(canvas, () => read(page));
  await runConsoleCommand(page, "gpuprobe on");
  await expect.poll(async () => (await read(page)).holding).toBe(false);
  expect(await submitted(page, 1500)).toBeGreaterThan(0);
  await expectSamePicture(canvas, held, await takePicture(canvas, () => read(page)));
  await runConsoleCommand(page, "gpuprobe off");
  await waitForHold(page);

  // Turned off for the session: every frame is submitted, for longer than an attempt waits, until it is on again.
  await runConsoleCommand(page, "holdframes off");
  await expect.poll(async () => await read(page)).toMatchObject({ holding: false, ended: "turned off" });
  const off = await read(page);
  expect(await submitted(page, 5000)).toBeGreaterThan(0);
  expect((await read(page)).repeated).toBe(off.repeated);
  await expectSamePicture(canvas, held, await takePicture(canvas, () => read(page)));
  await runConsoleCommand(page, "holdframes on");
  await waitForHold(page);
});

/**
 * Over `count` Engine frames: how many ran inside an animation frame callback, how many outside, and the most in one
 * animation frame. Animation frames are counted by a callback of the test's own in each, not told apart by their
 * timestamps: while the page's thread is held, Chromium gives two in a row the same one.
 */
const framePhases = (page: Page, count: number) => page.evaluate((wanted) => new Promise<{ inside: number; outside: number; most: number }>((resolve) => {
  type Observable = { add(callback: () => void): unknown; remove(observer: unknown): void };
  const engine = (globalThis as unknown as { __hapticPlayTest: { measuredScene(): { getEngine(): { onBeginFrameObservable: Observable } } } }).__hapticPlayTest.measuredScene().getEngine();
  const native = window.requestAnimationFrame;
  let running = false, live = true, inThisFrame = 0;
  const result = { inside: 0, outside: 0, most: 0 };
  const animationFrame = () => {
    if (!live) return;
    inThisFrame = 0;
    native.call(window, animationFrame);
  };
  native.call(window, animationFrame);
  window.requestAnimationFrame = (callback) => native.call(window, (stamp) => {
    running = true;
    try { callback(stamp); } finally { running = false; }
  });
  // The Engine's next request goes through the wrapper: the frame already queued is left out.
  let seen = -1;
  const observer = engine.onBeginFrameObservable.add(() => {
    if (++seen === 0) return;
    if (running) result.inside += 1; else result.outside += 1;
    result.most = Math.max(result.most, ++inThisFrame);
    if (seen < wanted) return;
    live = false;
    engine.onBeginFrameObservable.remove(observer);
    window.requestAnimationFrame = native;
    resolve(result);
  });
}), count);

test("a playing game draws each frame once after the browser's update, or in the animation frame when told to, with the same picture", async ({ page }) => {
  test.setTimeout(180_000);
  await openMinimalTestProject(page);
  await clickPlayAndWaitForOverlay(page);
  await waitForPlayLoaded(page);
  // Every frame is submitted, so each picture is one the phase drew.
  await runConsoleCommand(page, "holdframes off");
  const before = await read(page);
  expect(await framePhases(page, 20)).toEqual({ inside: 0, outside: 20, most: 1 });
  // A slow GPU skips most Engine frames (the queue limit), so how many of those 20 drew says nothing: the game goes on.
  await expect.poll(async () => (await read(page)).drawn).toBeGreaterThan(before.drawn + 5);
  await expect.poll(async () => (await read(page)).ticks).toBeGreaterThan(before.ticks + 5);
  const canvas = page.getByTestId("play-canvas");
  const picture = await takePicture(canvas, () => read(page));

  await runConsoleCommand(page, "framephase animationframe");
  await expect.poll(async () => (await framePhases(page, 5)).inside).toBe(5);
  const drawn = (await read(page)).drawn;
  await expect.poll(async () => (await read(page)).drawn).toBeGreaterThan(drawn + 5);
  await expectSamePicture(canvas, picture, await takePicture(canvas, () => read(page)));
  await runConsoleCommand(page, "framephase default");
  await expect.poll(async () => (await framePhases(page, 5)).outside).toBe(5);
});
