// Scratch: a changed button must not fail the picture comparison, a changed game pixel must. Copy to e2e/zz-forced.spec.ts.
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


const level = (page: Page, x: number, top: number) => page.evaluate(([x, top]) => {
  const canvas = document.querySelector<HTMLCanvasElement>('[data-testid="project-engine-canvas"]')!, gl = canvas.getContext("webgl2")!;
  const y = canvas.height - 1 - top!, pixel = new Uint8Array(4); let fixed: number[] | null = null; let last = "";
  const engine = (globalThis as unknown as { __hapticPlayTest: { measuredScene(): { getEngine(): { onEndFrameObservable: { add(run: () => void): void } } } } }).__hapticPlayTest.measuredScene().getEngine();
  const bump = () => {
  const bound = gl.getParameter(gl.FRAMEBUFFER_BINDING), scissor = gl.isEnabled(gl.SCISSOR_TEST), box = gl.getParameter(gl.SCISSOR_BOX), clear = gl.getParameter(gl.COLOR_CLEAR_VALUE), mask = gl.getParameter(gl.COLOR_WRITEMASK);
  gl.bindFramebuffer(gl.FRAMEBUFFER, null);
  gl.readPixels(x!, y, 1, 1, gl.RGBA, gl.UNSIGNED_BYTE, pixel);
  const was = [...pixel]; fixed ??= [was[0]! + 1, was[1]! + 1, was[2]! + 1];
  gl.enable(gl.SCISSOR_TEST); gl.scissor(x!, y, 1, 1); gl.colorMask(true, true, true, true);
  gl.clearColor(fixed[0]! / 255, fixed[1]! / 255, fixed[2]! / 255, 1); gl.clear(gl.COLOR_BUFFER_BIT);
  gl.readPixels(x!, y, 1, 1, gl.RGBA, gl.UNSIGNED_BYTE, pixel);
  gl.bindFramebuffer(gl.FRAMEBUFFER, bound); if (!scissor) gl.disable(gl.SCISSOR_TEST);
  gl.scissor(box[0], box[1], box[2], box[3]); gl.clearColor(clear[0], clear[1], clear[2], clear[3]); gl.colorMask(mask[0], mask[1], mask[2], mask[3]);
  last ||= `${was} -> ${[...pixel]}`;
  };
  engine.onEndFrameObservable.add(bump);
  return new Promise<string>((resolve) => setTimeout(() => resolve(last), 1500));
}, [x, top]);
const outcome = (run: Promise<void>) => run.then(() => "EQUAL", (error: Error) => error.message.split("\\n").slice(0, 4).join(" | "));
for (const at of [[300, 500], [1206, 31]] as const) test(`forced ${at}`, async ({ page }) => {
  test.setTimeout(180_000);
  await openMinimalTestProject(page);
  await clickPlayAndWaitForOverlay(page);
  await waitForPlayLoaded(page);
  await waitForHold(page);
  await page.waitForTimeout(500);
  const canvas = page.getByTestId("play-canvas"), focus = () => page.evaluate(() => document.activeElement?.getAttribute("data-testid"));
  const focused = await focus(), first = await takePicture(canvas, () => read(page)), whole = await canvas.screenshot();
  expect(whole.equals(first.png)).toBe(false);
  await page.addStyleTag({ content: "[data-testid=play-tools-open] { background: rgb(255 255 255 / 1%) !important; }" });
  await page.waitForTimeout(400);
  console.log("BUTTON whole page:", await outcome(expectSamePicture(canvas, { ...first, png: whole }, { ...first, png: await canvas.screenshot() })));
  console.log("BUTTON new capture:", await outcome(expectSamePicture(canvas, first, await takePicture(canvas, () => read(page)))));
  console.log("GAME", at, await level(page, at[0], at[1]));
  await page.waitForTimeout(300);
  console.log("GAME new capture:", await outcome(expectSamePicture(canvas, first, await takePicture(canvas, () => read(page)))));
  console.log("STILL HELD", (await read(page)).holding, "FOCUS", focused, await focus());
});
