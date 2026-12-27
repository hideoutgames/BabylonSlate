import { expect, test, type Page, type TestInfo } from "@playwright/test";
import { IPAD_TEST_TAG } from "./ipad-tag";
import { openMinimalTestProject } from "./minimal-project";
import { clickPlayAndWaitForOverlay, waitForPlayLoaded } from "./play";
import { SOFTWARE_GL_ARGS } from "./software-gl";

test.use({ launchOptions: { args: SOFTWARE_GL_ARGS } });

const MEASURE_MS = 5_000;
/** The refresh interval of the 60 Hz display a headless browser presents to. */
const REFRESH_MS = 1000 / 60;
/** A frame that holds the main thread this long makes the renderer sit frames out to free it (`HELD_THREAD_MS`). */
const HELD_THREAD_MS = 500;

type Observable = { add(callback: () => void): unknown; remove(observer: unknown): void };
type PlayHost = {
  __hapticPlayTest: {
    tickIndex(): number;
    rendering(): { presentation: { drawn: number; held: number }; frameBackpressure?: { skipped: number }; engineLoop?: { framePacing: string } };
    measuredScene(): { getEngine(): { onEndFrameObservable: Observable; _processFrame(time: number): void } };
    executeConsoleCommand(line: string): Promise<{ success: boolean; output: string }>;
  };
};
const command = (page: Page, line: string) =>
  page.evaluate(async (text) => (await (globalThis as unknown as PlayHost).__hapticPlayTest.executeConsoleCommand(text)).output, line);

/**
 * The page's animation frames over `ms` and the Engine frames in it, each with the time and number of the animation
 * frame it belongs to: the clock a cap is paced on. (An Engine frame runs in a task after its animation frame, on a busy
 * machine well after it, so when a frame is seen to have been drawn says little about its pace.) An Engine frame drew,
 * waited (the GPU had earlier frames to finish, or the view held its image) or was not due. `asked` counts the animation
 * frames the page asked for, without this measurement's own.
 */
const measure = (page: Page, ms: number) => page.evaluate((duration) => new Promise<{
  ms: number; ticks: number; asked: number; pacing: string | undefined; refreshes: number[]; frames: Array<{ at: number; refresh: number; drew: boolean; waited: boolean }>;
}>((resolve) => {
  const play = (globalThis as unknown as PlayHost).__hapticPlayTest;
  const engine = play.measuredScene().getEngine();
  const counts = () => {
    const { presentation, frameBackpressure } = play.rendering();
    return { drawn: presentation.drawn, waited: presentation.held + (frameBackpressure?.skipped ?? 0) };
  };
  const refreshes: number[] = [];
  const frames: Array<{ at: number; drew: boolean; waited: boolean }> = [];
  const ticks = play.tickIndex();
  let before = counts();
  const native = window.requestAnimationFrame;
  let asked = 0;
  window.requestAnimationFrame = (callback) => { asked += 1; return native.call(window, callback); };
  // The Engine is told the time of the animation frame its frame belongs to, however long after it the frame runs.
  const process = engine._processFrame;
  let running: number | null = null;
  engine._processFrame = (time) => { running = time; process.call(engine, time); };
  const end = engine.onEndFrameObservable.add(() => {
    const now = counts();
    if (running !== null) frames.push({ at: running, drew: now.drawn > before.drawn, waited: now.waited > before.waited });
    before = now;
    running = null;
  });
  const step = (now: number) => {
    refreshes.push(now);
    if (now - refreshes[0]! < duration) {
      native.call(window, step);
      return;
    }
    window.requestAnimationFrame = native;
    engine._processFrame = process;
    engine.onEndFrameObservable.remove(end);
    resolve({
      ms: now - refreshes[0]!, ticks: play.tickIndex() - ticks, asked, pacing: play.rendering().engineLoop?.framePacing, refreshes,
      frames: frames.map((frame) => ({ ...frame, refresh: refreshes.lastIndexOf(frame.at) })).filter((frame) => frame.refresh >= 0),
    });
  };
  native.call(window, step);
}), ms);

type Measured = Awaited<ReturnType<typeof measure>>;

/** Each drawn frame's distance from the one before, in animation frames and in time. */
function drawnIntervals({ frames }: Measured): Array<{ refreshes: number; ms: number }> {
  const drawn = frames.filter((frame) => frame.drew);
  return drawn.slice(1).map((frame, index) => ({ refreshes: frame.refresh - drawn[index]!.refresh, ms: frame.at - drawn[index]!.at }));
}

function summary(measured: Measured) {
  const { frames, refreshes } = measured;
  const gaps = refreshes.slice(1).map((at, index) => at - refreshes[index]!);
  const intervals = drawnIntervals(measured);
  const histogram: Record<string, number> = {};
  for (const entry of intervals) histogram[entry.refreshes] = (histogram[entry.refreshes] ?? 0) + 1;
  const times = intervals.map((entry) => entry.ms).sort((a, b) => a - b);
  return {
    ms: measured.ms, pacing: measured.pacing, askedPerSecond: (measured.asked * 1000) / measured.ms, animationFrames: gaps.length, engineFrames: frames.length, ticks: measured.ticks,
    drawn: frames.filter((frame) => frame.drew).length, waited: frames.filter((frame) => frame.waited).length,
    notDue: frames.filter((frame) => !frame.drew && !frame.waited).length,
    onTimeShare: gaps.filter((gap) => gap < REFRESH_MS * 1.5).length / gaps.length, longestGapMs: Math.max(...gaps),
    histogram, shortestMs: times[0] ?? null, medianMs: times[times.length >> 1] ?? null, longestMs: times.at(-1) ?? null,
  };
}
type Summary = ReturnType<typeof summary>;

/** Attaches what was measured and what this machine was too slow for the test to assert. */
async function record(testInfo: TestInfo, name: string, seen: Summary, notAsserted: string[]): Promise<void> {
  await testInfo.attach(name, { contentType: "application/json", body: JSON.stringify({ ...seen, notAsserted }) });
}

/**
 * Whether the machine left the cap alone to pace the frames: refreshes on time, an Engine frame in each (in every second
 * one where a timer waits for a cap of 30), none waiting.
 */
const paced = (seen: Summary) =>
  seen.onTimeShare >= 0.98 && seen.engineFrames >= (seen.animationFrames / (seen.pacing === "timer" ? 2 : 1)) * 0.98 && seen.waited <= seen.drawn * 0.02;

async function expectThirty(testInfo: TestInfo, name: string, measured: Measured, pacing: "timer" | "everyFrame" = "timer"): Promise<void> {
  const seen = summary(measured);
  const even = paced(seen);
  await record(testInfo, name, seen, even ? [] : ["even pacing: this machine did not keep up with the display"]);
  expect(seen.pacing).toBe(pacing);
  // On any machine: never above the cap, in all or between two frames (half a refresh of tolerance).
  expect(seen.drawn).toBeGreaterThan(0);
  expect(seen.drawn).toBeLessThanOrEqual((seen.ms / 1000) * 30 + 2);
  expect(seen.ticks).toBeGreaterThan(0);
  expect(seen.ticks).toBeLessThanOrEqual((seen.ms / 1000) * 30 + 3);
  expect(drawnIntervals(measured).filter(({ ms }) => ms < REFRESH_MS * 1.5)).toEqual([]);
  // On one that keeps up: every second refresh. A late refresh may cost a frame one more.
  if (even) expect(seen.histogram["2"] ?? 0).toBeGreaterThanOrEqual((seen.drawn - 1) * 0.95);
  // A timer asks for the frames' own animation frames (one more where a refresh came late); without it, for every one.
  if (even && pacing === "timer") expect(seen.askedPerSecond).toBeLessThanOrEqual(33);
  if (even && pacing === "everyFrame") expect(seen.askedPerSecond).toBeGreaterThan(55);
}

async function expectDisplayRate(testInfo: TestInfo, name: string, measured: Measured): Promise<void> {
  const seen = summary(measured);
  const threadFree = seen.longestGapMs < HELD_THREAD_MS;
  // Clearly past 30: then neither the GPU nor the game's worker, which share this machine's cores, is what limits it.
  const fast = seen.drawn >= (seen.ms / 1000) * 45;
  await record(testInfo, name, seen, [
    ...(threadFree ? [] : ["a frame due in every Engine frame: frames held the main thread"]),
    ...(fast ? [] : ["the game's rate: this machine draws too slowly to tell the display's from a cap's"]),
  ]);
  expect(seen.drawn).toBeGreaterThan(0);
  // A frame is due in every Engine frame; one that is not drawn waited for the GPU.
  if (threadFree) expect(seen.notDue).toBeLessThanOrEqual(3);
  if (fast) expect(seen.ticks).toBeGreaterThan(seen.engineFrames * 0.8);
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
  if (tablet) {
    await expectThirty(testInfo, "automatic", await measure(page, MEASURE_MS));
    // A chosen Display Refresh Rate is the display's on a tablet too.
    expect(await command(page, "framecap 0")).toBe("framecap 0 (display refresh rate)");
    await measure(page, 250);
  }
  await expectDisplayRate(testInfo, tablet ? "display" : "automatic", await measure(page, MEASURE_MS));
});

test("a cap of 30 draws on every second refresh of a 60 Hz display", async ({ page }, testInfo) => {
  test.setTimeout(180_000);
  await play(page);
  expect(await command(page, "framecap 30")).toBe("framecap 30");
  // The slot after the change of cap is counted from the last frame of the old one.
  await measure(page, 250);
  await expectThirty(testInfo, "cap-30", await measure(page, 2 * MEASURE_MS));
  // The same pace, asking for every animation frame.
  expect(await command(page, "framepacing everyframe")).toBe("framepacing everyframe");
  await measure(page, 250);
  await expectThirty(testInfo, "cap-30-everyframe", await measure(page, MEASURE_MS), "everyFrame");
  expect(await command(page, "framepacing default")).toBe("framepacing timer");
});
