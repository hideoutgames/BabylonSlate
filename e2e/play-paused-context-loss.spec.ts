import { expect, test } from "@playwright/test";
import { openMinimalTestProject } from "./minimal-project";
import { clickPlayAndWaitForOverlay, runConsoleCommand, waitForPlayLoaded } from "./play";
import { SOFTWARE_GL_ARGS } from "./software-gl";

test.use({ launchOptions: { args: SOFTWARE_GL_ARGS } });

test("a paused game shows its picture again after its graphics context is lost and restored", async ({ page }) => {
  test.setTimeout(180_000);
  await page.addInitScript(() => {
    const host = globalThis as unknown as { __contexts: Set<WebGL2RenderingContext> };
    host.__contexts = new Set();
    const make = HTMLCanvasElement.prototype.getContext as (this: HTMLCanvasElement, ...args: unknown[]) => unknown;
    (HTMLCanvasElement.prototype as unknown as { getContext: typeof make }).getContext = function (...args) {
      const context = make.apply(this, args);
      if (context instanceof WebGL2RenderingContext) host.__contexts.add(context);
      return context;
    };
  });
  await openMinimalTestProject(page);
  await clickPlayAndWaitForOverlay(page);
  await waitForPlayLoaded(page);
  await runConsoleCommand(page, "pause");
  const canvas = page.getByTestId("play-canvas");
  const drawn = () => page.evaluate(() => (globalThis as unknown as { __hapticPlayTest: { rendering(): { presentation: { drawn: number } } } })
    .__hapticPlayTest.rendering().presentation.drawn);
  // The pause shows its last frame, and draws no more.
  await expect.poll(async () => { const before = await drawn(); await page.waitForTimeout(500); return (await drawn()) - before; }).toBe(0);
  const paused = await canvas.screenshot();
  const before = await drawn();

  await page.evaluate(async () => {
    const contexts = [...(globalThis as unknown as { __contexts: Set<WebGL2RenderingContext> }).__contexts].filter((context) => !context.isContextLost());
    await Promise.all(contexts.map(async (context) => {
      const lost = context.getExtension("WEBGL_lose_context")!;
      lost.loseContext();
      await new Promise((resolve) => setTimeout(resolve, 200));
      lost.restoreContext();
    }));
  });
  await expect.poll(drawn, { timeout: 60_000 }).toBeGreaterThan(before);
  await expect.poll(async () => (await canvas.screenshot()).equals(paused), { timeout: 30_000 }).toBe(true);
});
