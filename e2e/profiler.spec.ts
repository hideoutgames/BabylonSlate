import { expect, test, type Page } from "@playwright/test";
import { openMinimalTestProject } from "./minimal-project";
import { openMainScene } from "./open-test-project";
import { clickPlayAndWaitForOverlay, openPlayTool } from "./play";

type PlayHost = { __hapticPlayTest?: { tickIndex(): number } };
const tick = (page: Page) => page.evaluate(() => (globalThis as unknown as PlayHost).__hapticPlayTest?.tickIndex() ?? -1);

test("Profiler records a session and captures a frame without losing the recording", async ({ page }) => {
  test.setTimeout(150_000);
  // Record Performance stops itself after Engine Settings' Profile Duration (10 s by default), and Play catches up at
  // most four ticks at a time, so on a slow software GPU the 30 ticks below can outlast it and Stop Recording leaves
  // mid-click. The longest duration keeps the recording running until the toolbar stops it.
  await page.addInitScript((key) => {
    try {
      const stored = JSON.parse(localStorage.getItem(key) ?? "{}") as { debuggerDefaults?: Record<string, unknown> };
      localStorage.setItem(key, JSON.stringify({ ...stored, debuggerDefaults: { ...stored.debuggerDefaults, profileDurationSeconds: 60 } }));
    } catch {
      // Frames without storage (about:blank) keep their defaults.
    }
  }, "haptic:engine-settings");
  // One box: a slow software GPU then draws enough frames to pick one from.
  await openMinimalTestProject(page);
  await openMainScene(page);
  await clickPlayAndWaitForOverlay(page);

  await openPlayTool(page, "profiler");
  const dialog = page.getByRole("dialog", { name: "Profiler" });
  const results = dialog.getByTestId("session-diagnostic-results");
  const result = dialog.getByTestId("profiler-result");
  await dialog.getByRole("button", { name: "Record Performance" }).first().click();
  const started = await tick(page);
  // The panel leaves the game playable above it: tapping the game gives it the keyboard back and leaves the panel open.
  const canvas = page.getByTestId("play-canvas");
  await canvas.click({ position: { x: 400, y: 120 } });
  await expect(dialog).toBeVisible();
  expect(await page.evaluate(() => document.activeElement?.getAttribute("data-testid"))).toBe("play-canvas");
  await expect.poll(() => tick(page), { timeout: 30_000 }).toBeGreaterThan(started + 30);
  // Closed, it leaves the recording running, and the toolbar shows it until it is stopped there.
  await dialog.getByRole("button", { name: "Close" }).click();
  await expect(dialog).toHaveCount(0);
  await page.getByTestId("play-profiler-recording").click();
  await expect(result).toContainText(/\d+ frames, \d+ ticks/);
  await expect(page.getByTestId("play-profiler-recording")).toHaveCount(0);

  await dialog.getByRole("button", { name: "Timeline" }).click();
  await expect(results.getByRole("table", { name: "Samples" })).toBeVisible();
  // Play sampled the engine's accounted memory while recording.
  await expect(results.getByRole("button", { name: "Memory" })).toBeVisible();
  await results.getByRole("button", { name: "Ticks", exact: true }).click();
  await expect(results.getByRole("columnheader", { name: "Script ms" })).toBeVisible();

  // Frames and ticks share one chart: a frame picked on it shows the tick it presents.
  const chart = results.getByRole("group", { name: /^Performance timeline: \d+ frames, \d+ ticks/ });
  const area = (await chart.boundingBox())!;
  const tip = chart.getByRole("tooltip");
  for (let x = area.width / 2; x < area.width - 4 && !(await tip.count()); x += 2) {
    await page.mouse.move(area.x + x, area.y + 22);
  }
  await expect(tip).toContainText(/^Frames, /);
  await page.mouse.down();
  await page.mouse.up();
  await expect(results).toContainText(/Presented by This Frame|The tick this frame presents was not recorded/);
  // A drag across it summarizes the frames and ticks in that range.
  await page.mouse.move(area.x + area.width * 0.3, area.y + 22);
  await page.mouse.down();
  await page.mouse.move(area.x + area.width * 0.7, area.y + 22, { steps: 8 });
  await page.mouse.up();
  const rangeSummary = results.getByRole("status", { name: "Range Summary" });
  await expect(rangeSummary).toContainText(/Frames \d+: median/);
  await expect(rangeSummary).toContainText(/Ticks \d+: median/);
  await rangeSummary.getByRole("button", { name: "Clear Range" }).click();
  await expect(rangeSummary).toHaveCount(0);

  await dialog.getByRole("button", { name: "Frame", exact: true }).click();
  await dialog.getByRole("button", { name: "Capture Frame" }).click();
  await expect(result).toContainText(/Frame \d+, Tick \d+/, { timeout: 30_000 });
  await expect(results.getByRole("list", { name: "Executed Frame Stages" }).getByRole("button").first()).toBeVisible();

  // The capture sits beside the recording instead of replacing it.
  await dialog.getByRole("button", { name: "Summary" }).click();
  await expect(result).toContainText(/\d+ frames, \d+ ticks/);

  // The console records and stops through the same Profiler.
  await openPlayTool(page, "console");
  const input = page.getByTestId("debug-console-input");
  await input.fill("profile start");
  await page.getByTestId("debug-console-submit").click();
  await expect(page.getByTestId("play-profiler-recording")).toBeVisible();
  await input.fill("profile stop");
  await page.getByTestId("debug-console-submit").click();
  await expect(page.getByTestId("play-profiler-recording")).toHaveCount(0);
  await expect(result).toContainText(/\d+ frames, \d+ ticks/);

  // Both recordings stay, and the Summary compares the new one with the first.
  await expect(dialog.getByRole("combobox", { name: "Recording" })).toContainText(/^Recording 2 /);
  await dialog.getByRole("button", { name: "Profiler Actions" }).click();
  await page.getByRole("menuitem", { name: "Compare With" }).click();
  await page.getByRole("menuitemradio", { name: /^Recording 1 / }).click();
  await expect(results.getByTestId("profile-compare-row").first()).toContainText("→");
  await page.keyboard.press("Escape");

  // Over the whole screen the panel makes way for the game it records, and comes back with the trace in its list.
  if (await page.getByRole("menu").count()) await page.keyboard.press("Escape");
  await dialog.getByRole("button", { name: "Full Screen" }).click();
  expect((await dialog.boundingBox())!.height).toBe(page.viewportSize()!.height);
  await dialog.getByRole("button", { name: "Traces" }).click();
  await dialog.getByRole("button", { name: "Record Trace" }).click();
  await expect(dialog).toHaveCount(0);
  await page.getByTestId("play-profiler-recording").click();
  await expect(dialog.getByTestId("trace-list-row")).toHaveCount(1, { timeout: 30_000 });
  await dialog.getByRole("button", { name: "Close" }).click();
  await page.getByTestId("play-overlay-close").click();
  // The last trace opens once the game stops.
  await expect(page.getByTestId("document-workspace-trace")).toBeVisible({ timeout: 30_000 });
});
