import { expect, test, type Page, type TestInfo } from "@playwright/test";
import { IPAD_TEST_TAG } from "./ipad-tag";
import { openMinimalTestProject } from "./minimal-project";
import { clickPlayAndWaitForOverlay, waitForPlayLoaded } from "./play";
import { SOFTWARE_GL_ARGS } from "./software-gl";

test.use({ launchOptions: { args: SOFTWARE_GL_ARGS } });

const MEASURE_MS = 5_000;

type PlayHost = {
  __hapticPlayTest: {
    tickIndex(): number;
    rendering(): { presentation: { drawn: number; held: number }; frameBackpressure?: { skipped: number } };
    executeConsoleCommand(line: string): Promise<{ success: boolean; output: string }>;
  };
};
const command = (page: Page, line: string) =>
  page.evaluate(async (text) => (await (globalThis as unknown as PlayHost).__hapticPlayTest.executeConsoleCommand(text)).output, line);

/** The page's animation frames over `ms`, and each drawn frame's distance from the one before, in animation frames and in time. */
const measure = (page: Page, ms: number) => page.evaluate((duration) => new Promise<{
  ms: number; animationFrames: number; drawn: number; waited: number; ticks: number; intervals: Array<{ frames: number; ms: number }>;
}>((resolve) => {
  const play = (globalThis as unknown as PlayHost).__hapticPlayTest;
  const drawnNow = () => play.rendering().presentation.drawn;
  // Frames that were due and not drawn: the GPU still had earlier ones to finish, or the view held its image.
  const waitedNow = () => { const { presentation, frameBackpressure } = play.rendering(); return presentation.held + (frameBackpressure?.skipped ?? 0); };
  const intervals: Array<{ frames: number; ms: number }> = [];
  let start = 0, frames = 0, drawnStart = 0, ticksStart = 0, waitedStart = 0, drawn = 0, last: { frame: number; at: number } | null = null;
  const step = (now: number) => {
    const count = drawnNow();
    if (!start) {
      [start, drawnStart, drawn, ticksStart, waitedStart] = [now, count, count, play.tickIndex(), waitedNow()];
    } else {
      frames += 1;
      if (count !== drawn) {
        if (last) intervals.push({ frames: frames - last.frame, ms: now - last.at });
        last = { frame: frames, at: now };
        drawn = count;
      }
      if (now - start >= duration) {
        resolve({ ms: now - start, animationFrames: frames, drawn: count - drawnStart, waited: waitedNow() - waitedStart, ticks: play.tickIndex() - ticksStart, intervals });
        return;
      }
    }
    requestAnimationFrame(step);
  };
  requestAnimationFrame(step);
}), ms);

type Measured = Awaited<ReturnType<typeof measure>>;

/** How many drawn frames came 1, 2, 3, ... animation frames after the one before. */
const histogram = ({ intervals }: Measured) => {
  const counts: Record<string, number> = {};
  for (const { frames } of intervals) counts[frames] = (counts[frames] ?? 0) + 1;
  return counts;
};

async function record(testInfo: TestInfo, name: string, measured: Measured): Promise<void> {
  const { intervals, ...totals } = measured;
  const times = intervals.map((entry) => entry.ms).sort((a, b) => a - b);
  await testInfo.attach(name, { contentType: "application/json", body: JSON.stringify({
    ...totals, histogram: histogram(measured), shortestMs: times[0], medianMs: times[times.length >> 1], longestMs: times.at(-1),
  }) });
}

/** One game frame on every second refresh of a 60 Hz display; a software renderer may come late, never early. */
function expectEvenThirty(measured: Measured): void {
  expect(measured.drawn).toBeLessThanOrEqual((measured.ms / 1000) * 30 + 2);
  expect(measured.ticks).toBeLessThanOrEqual((measured.ms / 1000) * 30 + 3);
  // The machine may stall; what came on time came two refreshes after the last frame, and that is most of it.
  const onTime = measured.intervals.filter(({ ms }) => ms < 42);
  expect(onTime.filter(({ frames, ms }) => frames !== 2 || ms < 25)).toEqual([]);
  expect(onTime.length).toBeGreaterThan(measured.intervals.length / 2);
}

async function play(page: Page): Promise<void> {
  await openMinimalTestProject(page);
  await clickPlayAndWaitForOverlay(page);
  await waitForPlayLoaded(page);
  // The scheduler has measured the display, which paces a cap, once the game has run for a while.
  await expect.poll(() => page.evaluate(() => (globalThis as unknown as PlayHost).__hapticPlayTest.tickIndex()), { timeout: 60_000 }).toBeGreaterThan(60);
}

test(`Play under Automatic runs at the display's rate on a computer and at 30 on a tablet ${IPAD_TEST_TAG}`, async ({ page }, testInfo) => {
  test.setTimeout(180_000);
  const tablet = testInfo.project.name === "ipad-landscape";
  await play(page);
  expect(await command(page, "framecap")).toBe(tablet ? "framecap 30 (Automatic)" : "framecap 0 (display refresh rate, Automatic)");
  const measured = await measure(page, MEASURE_MS);
  await record(testInfo, "automatic", measured);
  if (tablet) {
    expectEvenThirty(measured);
    // A chosen Display Refresh Rate is the display's on a tablet too.
    expect(await command(page, "framecap 0")).toBe("framecap 0 (display refresh rate)");
  }
  const display = tablet ? await measure(page, MEASURE_MS) : measured;
  await record(testInfo, "display", display);
  // A frame is due on every animation frame, whatever rate this machine's browser gives them at; a software GPU that has
  // not finished the last two makes one wait.
  expect(display.drawn + display.waited).toBeGreaterThanOrEqual(display.animationFrames - 3);
  expect(display.ticks).toBeGreaterThan(display.animationFrames * 0.8);
});

test("a cap of 30 draws on every second refresh of a 60 Hz display", async ({ page }, testInfo) => {
  test.setTimeout(180_000);
  await play(page);
  expect(await command(page, "framecap 30")).toBe("framecap 30");
  // The slot after the change of cap is counted from the last frame of the old one.
  await measure(page, 250);
  const measured = await measure(page, 2 * MEASURE_MS);
  await record(testInfo, "cap-30", measured);
  expectEvenThirty(measured);
});
