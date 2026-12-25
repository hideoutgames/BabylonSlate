import { expect, test } from "@playwright/test";
import { openMinimalTestProject } from "./minimal-project";
import { clickPlayAndWaitForOverlay, waitForPlayLoaded } from "./play";
import { keepPageUnisolated } from "./snapshot-transport";
import { SOFTWARE_GL_ARGS } from "./software-gl";

if (process.env.HAPTIC_RENDER_NATIVE_GPU !== "1" || process.env.CI)
  test.use({ launchOptions: { args: SOFTWARE_GL_ARGS } });

/** What the page may hold more of after the measured Play, heap and ArrayBuffers together. */
const GROWTH_LIMIT_MB = 4;
const PLAY_MS = 20_000;

type Host = { __hapticPlayTest: { tickIndex(): number }; __poses: number };

test("a page without shared memory, as the iOS app's is, plays on transferred poses and holds no more for it", async ({ page }) => {
  test.setTimeout(180_000);
  await keepPageUnisolated(page);
  await page.addInitScript(() => {
    const host = globalThis as unknown as Host;
    host.__poses = 0;
    const Native = globalThis.Worker;
    globalThis.Worker = class extends Native {
      constructor(url: string | URL, options?: WorkerOptions) {
        super(url, options);
        this.addEventListener("message", (event: MessageEvent<{ channel?: string } | null>) => {
          if (event.data?.channel === "snapshot") host.__poses += 1;
        });
      }
    };
  });
  await openMinimalTestProject(page);
  expect(await page.evaluate(() => [crossOriginIsolated, typeof SharedArrayBuffer])).toEqual([false, "undefined"]);
  await clickPlayAndWaitForOverlay(page);
  await waitForPlayLoaded(page);
  await page.waitForTimeout(5_000);

  const cdp = await page.context().newCDPSession(page);
  const read = async () => {
    await cdp.send("HeapProfiler.collectGarbage");
    const usage = (await cdp.send("Runtime.getHeapUsage")) as { usedSize: number; backingStorageSize?: number };
    const { ticks, poses } = await page.evaluate(() => {
      const host = globalThis as unknown as Host;
      return { ticks: host.__hapticPlayTest.tickIndex(), poses: host.__poses };
    });
    return { ticks, poses, megabytes: (usage.usedSize + (usage.backingStorageSize ?? 0)) / 1048576 };
  };
  const before = await read();
  await page.waitForTimeout(PLAY_MS);
  const after = await read();
  expect(after.ticks - before.ticks).toBeGreaterThan(20);
  expect(after.poses - before.poses).toBeGreaterThan(20);
  expect(after.megabytes - before.megabytes).toBeLessThan(GROWTH_LIMIT_MB);
});
